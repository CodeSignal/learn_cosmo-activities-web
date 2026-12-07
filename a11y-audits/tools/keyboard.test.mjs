/**
 * Keyboard behavior for MCQ and matrix radios/checkboxes.
 *
 * Arrows move focus without selecting. Enter/Space selects the focused option.
 * On a single-select MCQ, that also moves focus to the next question (or to the
 * explanation textarea when one follows). Checkboxes and matrix cells keep focus.
 *
 * Text input Next (click, Enter, or Tab) in the side-content layout brings the
 * next question fully into view in the smoothly scrolling main pane.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { REPO_ROOT, ensureServer, openPlay, selectExample } from './lib/harness.js';

// Selecting an example rewrites these, so keep the developer's copies intact.
const DATA_FILES = ['question.md', 'answer.md', 'report.md', 'score.json'].map((f) =>
  path.join(REPO_ROOT, 'data', f)
);
const [QUESTION_FILE, ...RESULT_FILES] = DATA_FILES;

let stopServer;
let browser;
let savedData;

before(async () => {
  savedData = await Promise.all(DATA_FILES.map((f) => readFile(f, 'utf8').catch(() => null)));
  stopServer = await ensureServer();
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await stopServer?.();
  await Promise.all(
    DATA_FILES.map((f, i) =>
      savedData[i] === null ? unlink(f).catch(() => {}) : writeFile(f, savedData[i])
    )
  );
});

async function newPage(t, contextOptions) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
    ...contextOptions
  });
  t.after(() => context.close());
  return context.newPage();
}

async function open(t, example, contextOptions) {
  const page = await newPage(t, contextOptions);
  await selectExample(example);
  await openPlay(page);
  return page;
}

// Like open(), for an activity written in the test. This is what selecting an example does:
// replace question.md and drop the previous activity's saved results.
async function openActivity(t, markdown, contextOptions) {
  const page = await newPage(t, contextOptions);
  await writeFile(QUESTION_FILE, markdown);
  await Promise.all(RESULT_FILES.map((f) => unlink(f).catch(() => {})));
  await openPlay(page);
  return page;
}

const focusedId = (page) => page.evaluate(() => document.activeElement?.id || null);
const ids = (locator) => locator.evaluateAll((els) => els.map((e) => e.id));
const checked = (locator) => locator.evaluateAll((els) => els.map((e) => e.checked));
const mcqInputs = (page, qIdx) =>
  page.locator(`.mcq-question[data-question-index="${qIdx}"] input`);

describe('MCQ single-select', () => {
  // mcq-2-questions.md: question 0 is single-select, question 1 is multi-select.
  const EXAMPLE = 'mcq-2-questions.md';

  test('arrows move focus without selecting, and wrap', async (t) => {
    const page = await open(t, EXAMPLE);
    const radios = mcqInputs(page, 0);
    const radioIds = await ids(radios);
    await radios.first().focus();

    await page.keyboard.press('ArrowDown');
    assert.equal(await focusedId(page), radioIds[1]);
    await page.keyboard.press('ArrowRight');
    assert.equal(await focusedId(page), radioIds[2]);
    await page.keyboard.press('ArrowUp');
    assert.equal(await focusedId(page), radioIds[1]);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await focusedId(page), radioIds.at(-1), 'ArrowLeft from the first option wraps');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focusedId(page), radioIds[0], 'ArrowDown from the last option wraps');

    assert.deepEqual(await checked(radios), radioIds.map(() => false));
  });

  for (const key of ['Space', 'Enter']) {
    test(`${key} selects the focused option and moves to the next question`, async (t) => {
      const page = await open(t, EXAMPLE);
      const radios = mcqInputs(page, 0);
      await radios.first().focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press(key);

      assert.deepEqual(await checked(radios), [false, true, false, false]);
      const [nextFirst] = await ids(mcqInputs(page, 1));
      assert.equal(await focusedId(page), nextFirst);
      assert.deepEqual(await checked(mcqInputs(page, 1)), [false, false, false, false]);
    });
  }

  test('holding Space does not select an option in the next question', async (t) => {
    const page = await open(t, EXAMPLE);
    await mcqInputs(page, 0).first().focus();
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');

    assert.deepEqual(await checked(mcqInputs(page, 0)), [true, false, false, false]);
    assert.deepEqual(await checked(mcqInputs(page, 1)), [false, false, false, false]);
  });

  test('a mouse click selects without moving focus to the next question', async (t) => {
    const page = await open(t, EXAMPLE);
    await page.locator('.mcq-question[data-question-index="0"] .mcq-option').nth(2).click();

    assert.deepEqual(await checked(mcqInputs(page, 0)), [false, false, true, false]);
    const nextIds = await ids(mcqInputs(page, 1));
    assert.ok(!nextIds.includes(await focusedId(page)));
  });
});

describe('MCQ multi-select', () => {
  const EXAMPLE = 'mcq-2-questions.md';

  test('arrows move focus without toggling, and wrap', async (t) => {
    const page = await open(t, EXAMPLE);
    const boxes = mcqInputs(page, 1);
    const boxIds = await ids(boxes);
    await boxes.first().focus();

    await page.keyboard.press('ArrowDown');
    assert.equal(await focusedId(page), boxIds[1]);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    assert.equal(await focusedId(page), boxIds.at(-1));

    assert.deepEqual(await checked(boxes), boxIds.map(() => false));
  });

  test('Space and Enter toggle the focused box and keep focus', async (t) => {
    const page = await open(t, EXAMPLE);
    const boxes = mcqInputs(page, 1);
    const boxIds = await ids(boxes);
    await boxes.first().focus();

    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.deepEqual(await checked(boxes), [true, false, true, false]);
    assert.equal(await focusedId(page), boxIds[2]);

    await page.keyboard.press('Space');
    assert.deepEqual(await checked(boxes), [true, false, false, false]);
  });

  test('holding Space toggles only once', async (t) => {
    const page = await open(t, EXAMPLE);
    const boxes = mcqInputs(page, 1);
    await boxes.first().focus();
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');

    assert.deepEqual(await checked(boxes), [true, false, false, false]);
  });
});

describe('MCQ with an explanation', () => {
  // mcq.md: one single-select question with "Explain Your Answer".
  const EXAMPLE = 'mcq.md';

  test('Space selects and moves focus to the explanation textarea', async (t) => {
    const page = await open(t, EXAMPLE);
    const radios = mcqInputs(page, 0);
    await radios.first().focus();
    await page.keyboard.press('Space');

    assert.deepEqual(await checked(radios), [true, false, false, false]);
    assert.equal(
      await page.evaluate(() => document.activeElement?.classList.contains('mcq-explain-textarea')),
      true
    );
  });

  test('holding Space does not type into the explanation, but typing works after release', async (t) => {
    const page = await open(t, EXAMPLE);
    await mcqInputs(page, 0).first().focus();
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');

    const textarea = page.locator('.mcq-explain-textarea');
    assert.equal(await textarea.inputValue(), '');
    await page.keyboard.type('a b');
    assert.equal(await textarea.inputValue(), 'a b');
  });
});

describe('Matrix', () => {
  // matrix.md: five rows, two columns.
  const EXAMPLE = 'matrix.md';
  const rowInputs = (page, rowIdx) =>
    page.locator(`#matrix-tbody tr[data-row-index="${rowIdx}"] input[type="radio"]`);

  test('arrows move focus within the row without selecting, and wrap', async (t) => {
    const page = await open(t, EXAMPLE);
    const row = rowInputs(page, 0);
    const rowIds = await ids(row);
    await row.first().focus();

    await page.keyboard.press('ArrowRight');
    assert.equal(await focusedId(page), rowIds[1]);
    await page.keyboard.press('ArrowRight');
    assert.equal(await focusedId(page), rowIds[0], 'ArrowRight from the last cell wraps');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focusedId(page), rowIds[1], 'ArrowDown stays in the row');
    await page.keyboard.press('ArrowUp');
    assert.equal(await focusedId(page), rowIds[0]);

    assert.deepEqual(await checked(page.locator('#matrix-tbody input')), Array(10).fill(false));
  });

  for (const key of ['Space', 'Enter']) {
    test(`${key} selects the focused cell and keeps focus`, async (t) => {
      const page = await open(t, EXAMPLE);
      const row = rowInputs(page, 0);
      const rowIds = await ids(row);
      await row.first().focus();

      await page.keyboard.press(key);
      assert.deepEqual(await checked(row), [true, false]);
      assert.equal(await focusedId(page), rowIds[0]);

      await page.keyboard.press('ArrowRight');
      await page.keyboard.press(key);
      assert.deepEqual(await checked(row), [false, true], 'choosing another cell clears the first');
      assert.equal(await focusedId(page), rowIds[1]);
      assert.deepEqual(await checked(rowInputs(page, 1)), [false, false]);
    });
  }
});

describe('Text input Next in the side-content layout', () => {
  // The main pane scrolls with CSS scroll-behavior: smooth, and the bug cut those smooth scrolls
  // short. Chromium animates them even under reducedMotion: 'reduce', which only emulates the
  // media query, but a browser that honored it would jump instantly and pass with the bug in place.
  const SMOOTH = { reducedMotion: 'no-preference' };

  // text-input-split-screen-sim.md: three short questions beside a side panel. In this short
  // viewport each next question starts below the fold of the main pane.
  const EXAMPLE = 'text-input-split-screen-sim.md';
  const SHORT = { viewport: { width: 1280, height: 400 }, ...SMOOTH };

  // Eight spreadsheet-style questions beside a reference table. In a desktop viewport the next
  // question often starts on screen with its Next button, or part of its input, cut off.
  const SPREADSHEET = [
    '__Type__', 'Text Input',
    '__Content__', '| Month | Revenue |\n| --- | --- |\n| Jan | 120 |\n| Feb | 135 |',
    ...Array.from({ length: 8 }, (_, i) => [
      '__Practice Question__', `What value should cell C${i + 2} show?`,
      '__Correct Answers__', `- ${i + 1} [kind: numeric] [options: threshold=0,precision=0]`
    ]).flat()
  ].join('\n\n');
  const DESKTOP = { viewport: { width: 1280, height: 800 }, ...SMOOTH };

  const question = (page, qIdx) =>
    page.locator(`.text-input-question[data-question-index="${qIdx}"]`);

  // Resolves once the pane has stopped moving (a smooth scroll finished, or was cut short),
  // and not before the focus handler's delayed re-scrolls (up to 200ms) have run.
  const scrollSettled = (page) =>
    page.evaluate(() => new Promise((resolve) => {
      const pane = document.querySelector('.activity-main-pane-scroll');
      const start = performance.now();
      let last = NaN;
      let still = 0;
      const tick = () => {
        still = pane.scrollTop === last ? still + 1 : 0;
        last = pane.scrollTop;
        if (still >= 10 && performance.now() - start > 300) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));

  // Where the element sits relative to the visible part of the pane.
  const panePlacement = (locator) =>
    locator.evaluate((el) => {
      const pane = document.querySelector('.activity-main-pane-scroll');
      const paneRect = pane.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      return {
        top: Math.round(rect.top - paneRect.top),
        bottom: Math.round(rect.bottom - paneRect.top),
        paneHeight: Math.round(paneRect.height),
        scrollTop: Math.round(pane.scrollTop)
      };
    });
  const inView = ({ top, bottom, paneHeight }) => top >= 0 && bottom <= paneHeight;

  const ADVANCE = {
    'clicking Next': (page, qIdx) => question(page, qIdx).locator('.text-input-next-button').click(),
    'Enter on Next': async (page) => {
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
    },
    'tabbing past Next': async (page) => {
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
    }
  };

  for (const [how, advance] of Object.entries(ADVANCE)) {
    test(`${how} scrolls the next question fully into view`, async (t) => {
      const page = await open(t, EXAMPLE, SHORT);
      const count = await page.locator('.text-input-question').count();
      await question(page, 0).locator('.text-input-field').click();

      for (let qIdx = 0; qIdx < count - 1; qIdx++) {
        const next = question(page, qIdx + 1);
        const nextField = next.locator('.text-input-field');
        const start = await panePlacement(nextField);
        assert.ok(!inView(start), `question ${qIdx + 2} starts out of view: ${JSON.stringify(start)}`);

        await page.keyboard.type('a');
        await advance(page, qIdx);
        await scrollSettled(page);

        assert.equal(await focusedId(page), await nextField.getAttribute('id'));
        const landed = await panePlacement(next);
        assert.ok(inView(landed), `question ${qIdx + 2} is fully in view: ${JSON.stringify(landed)}`);
      }
    });
  }

  test('clicking Next shows each whole question, Next button included, at 1280x800', async (t) => {
    const page = await openActivity(t, SPREADSHEET, DESKTOP);
    const count = await page.locator('.text-input-question').count();
    await question(page, 0).locator('.text-input-field').click();

    for (let qIdx = 0; qIdx < count - 1; qIdx++) {
      await page.keyboard.type('1');
      await question(page, qIdx).locator('.text-input-next-button').click();
      await scrollSettled(page);

      const next = question(page, qIdx + 1);
      assert.equal(await focusedId(page), await next.locator('.text-input-field').getAttribute('id'));
      const landed = await panePlacement(next);
      assert.ok(inView(landed), `question ${qIdx + 2} is fully in view: ${JSON.stringify(landed)}`);
    }
  });
});
