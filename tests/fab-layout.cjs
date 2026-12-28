const assert = require('node:assert/strict');

async function measureFabLayout(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#gist-workspace-extension')?.shadowRoot;
    const dialog = root?.querySelector('dialog[open]');
    const orb = root?.querySelector('.gw-main');
    const content = root?.querySelector('.content');
    const close = root?.querySelector('.workspace-close');
    const orbBox = orb?.getBoundingClientRect();
    const contentBox = content?.getBoundingClientRect();
    const closeStyle = close ? getComputedStyle(close) : null;
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      dialogClientWidth: dialog?.clientWidth ?? 0,
      dialogScrollWidth: dialog?.scrollWidth ?? 0,
      orbLeft: orbBox ? +orbBox.left.toFixed(2) : null,
      orbRight: orbBox ? +orbBox.right.toFixed(2) : null,
      orbHeight: orbBox ? +orbBox.height.toFixed(2) : null,
      contentLeft: contentBox ? +contentBox.left.toFixed(2) : null,
      contentRight: contentBox ? +contentBox.right.toFixed(2) : null,
      closeVisible: Boolean(close && closeStyle.display !== 'none' && close.getClientRects().length),
    };
  });
}

async function assertFabLayout(page, width, label) {
  await page.waitForFunction(expected => {
    const orb = document.querySelector('#gist-workspace-extension')?.shadowRoot?.querySelector('dialog[open] .gw-main');
    if (!orb) return false;
    const right = orb.getBoundingClientRect().right;
    return Math.abs(right - (expected - 4)) < 1 || orb.getBoundingClientRect().left <= 5;
  }, width);
  const layout = await measureFabLayout(page);
  assert.equal(layout.innerWidth, width, label + ' innerWidth');
  assert.ok(layout.docScrollWidth <= width, label + ' document overflow: ' + JSON.stringify(layout));
  assert.ok(layout.dialogScrollWidth <= layout.dialogClientWidth, label + ' dialog overflow: ' + JSON.stringify(layout));
  assert.ok(layout.orbLeft >= 0 && layout.orbRight <= width + 0.5, label + ' orb outside viewport: ' + JSON.stringify(layout));
  if (width <= 550) {
    assert.equal(layout.orbHeight, 44, label + ' compact orb size');
    assert.equal(layout.closeVisible, true, label + ' close button should stay visible');
    assert.ok(layout.contentLeft >= 5 && layout.contentLeft <= 8, label + ' content left gutter: ' + JSON.stringify(layout));
    assert.ok(width - layout.contentRight >= 5 && width - layout.contentRight <= 8, label + ' content right gutter: ' + JSON.stringify(layout));
  } else {
    assert.equal(layout.orbHeight, 36, label + ' desktop orb size');
    assert.equal(layout.closeVisible, false, label + ' close button should hide when orb is visible');
  }
  return layout;
}

async function checkFabLayout(page) {
  const original = page.viewportSize();
  const dialog = page.locator('#gist-workspace-extension').locator('dialog[open]');
  if (!(await dialog.count())) {
    await page.locator('#gist-workspace-extension .gw-main').click();
    await dialog.waitFor();
  }
  const results = {};
  try {
    for (const width of [1280, 551, 550, 523, 375]) {
      await page.setViewportSize({ width, height: width === 523 ? 697 : 800 });
      results[width] = await assertFabLayout(page, width, 'width ' + width);
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await assertFabLayout(page, 1280, 'wide before shrink');
    await page.setViewportSize({ width: 523, height: 697 });
    results.shrink = await assertFabLayout(page, 523, 'shrink to 523');
    await page.setViewportSize({ width: 1280, height: 800 });
    results.expand = await assertFabLayout(page, 1280, 'expand back to 1280');

    const orb = page.locator('#gist-workspace-extension dialog[open] .gw-main');
    const box = await orb.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(80, 280, { steps: 8 });
    await page.mouse.up();
    await page.setViewportSize({ width: 523, height: 697 });
    results.dragged = await measureFabLayout(page);
    assert.ok(results.dragged.docScrollWidth <= 523, 'dragged orb document overflow');
    assert.ok(results.dragged.dialogScrollWidth <= results.dragged.dialogClientWidth, 'dragged orb dialog overflow');
    assert.ok(results.dragged.orbLeft >= 0 && results.dragged.orbRight <= 523.5, 'dragged orb stays in view');
    assert.ok(results.dragged.contentLeft >= 5 && 523 - results.dragged.contentRight <= 8, 'dragged orb keeps content gutters');
    assert.equal(results.dragged.closeVisible, true);

    await page.setViewportSize({ width: 550, height: 800 });
    results.edge550 = await measureFabLayout(page);
    assert.ok(results.edge550.docScrollWidth <= 550, 'breakpoint 550 document overflow');
    assert.equal(results.edge550.closeVisible, true);
    await page.setViewportSize({ width: 551, height: 800 });
    results.edge551 = await measureFabLayout(page);
    assert.ok(results.edge551.docScrollWidth <= 551, 'breakpoint 551 document overflow');
    assert.equal(results.edge551.closeVisible, false);
    assert.equal(results.edge551.orbHeight, 36);

    await page.setViewportSize({ width: 1280, height: 800 });
    const restore = await orb.boundingBox();
    await page.mouse.move(restore.x + restore.width / 2, restore.y + restore.height / 2);
    await page.mouse.down();
    await page.mouse.move(1260, 320, { steps: 8 });
    await page.mouse.up();
    await assertFabLayout(page, 1280, 'restore right dock');
  } finally {
    if (original) await page.setViewportSize(original);
  }
  return results;
}

module.exports = { checkFabLayout, measureFabLayout };
