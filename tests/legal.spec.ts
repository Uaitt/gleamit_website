import { test, expect, type Locator, type Page } from '@playwright/test';
import { expectClearsNav, horizontalOverflow, settleScroll, toc, toggleDark, viewports } from './matrix';
import { cardBackground, pageBackground } from './theme';

const section = (page: Page, id: string) =>
  page.locator(`xpath=//h2[@id="${id}"]/following-sibling::*[not(self::h2)][preceding-sibling::h2[1][@id="${id}"]]`);

const sectionText = async (section: Locator) => (await section.allInnerTexts()).join('\n');

const pages = [
  { route: '/privacy/', heading: 'Privacy Policy', version: 12, effective: 'Effective 30 November 2026' },
  { route: '/terms/', heading: 'Terms and conditions', version: 10, effective: 'Effective 30 November 2026' },
];

for (const { route, heading, version, effective } of pages) {
  test.describe(route, () => {
    test('states its version and effective date in the body', async ({ page }) => {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.locator('.masthead .meta')).toHaveText(`Version ${version} · ${effective}`);
    });

    // The banned-word guardrail does not apply here: the medical disclaimer has to say "diagnose".
    test('keeps the punctuation guardrail: no em or en dashes', async ({ page }) => {
      await page.goto(route);
      const copy = await page.locator('body').innerText();
      expect(copy).not.toContain('—');
      expect(copy).not.toContain('–');
    });

    test('gives the Gleamit support address as the only contact', async ({ page }) => {
      await page.goto(route);
      const contact = page.locator('.prose h2#contact ~ *').filter({ hasNot: page.locator('h2') });
      await expect(contact.getByRole('link', { name: 'support@gleamit.app' })).toHaveAttribute(
        'href',
        'mailto:support@gleamit.app',
      );
      expect(await page.locator('body').innerText()).not.toMatch(/@gmail\.com/);
    });

    test('cross-links to the other text page by its unversioned route', async ({ page }) => {
      await page.goto(route);
      const other = route === '/privacy/' ? '/terms/' : '/privacy/';
      await expect(page.locator(`.prose a[href="${other}"]`).first()).toBeVisible();
    });

    for (const viewport of viewports) {
      test.describe(`at ${viewport.width}px`, () => {
        test.beforeEach(async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(route);
        });

        test('lists every section of the text, and only one ToC is on show', async ({ page }) => {
          const shown = toc(page, viewport.width);
          const hidden = page.locator(viewport.width > 900 ? '.toc-narrow' : '.toc-wide');
          await expect(shown).toBeVisible();
          await expect(hidden).toBeHidden();

          const sections = await page.locator('.prose h2').allInnerTexts();
          expect(sections.length).toBeGreaterThan(5);
          await expect(shown.locator('.toc-list a')).toHaveText(sections);
        });

        test('every ToC entry jumps to its section, clear of the sticky nav', async ({ page }) => {
          // Reduced motion turns the site's smooth scrolling off, so each jump lands in one step.
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.reload();

          const shown = toc(page, viewport.width);
          if (viewport.width <= 900) await shown.locator('summary').click();

          const hrefs = await shown.locator('.toc-list a').evaluateAll((els) => els.map((el) => el.getAttribute('href')!));
          for (const href of hrefs) {
            await page.goto(`${route}${href}`);
            await settleScroll(page);
            await expectClearsNav(page, page.locator(`.prose ${href}`), href);
          }
        });

        test('keeps the ToC clear of the text', async ({ page }) => {
          const shown = toc(page, viewport.width);
          const tocBox = (await shown.boundingBox())!;
          const proseBox = (await page.locator('.prose').boundingBox())!;

          const clearsSideways = tocBox.x + tocBox.width <= proseBox.x + 1;
          const clearsAbove = tocBox.y + tocBox.height <= proseBox.y + 1;
          expect(clearsSideways || clearsAbove, 'the ToC overlaps the text').toBe(true);
        });

        test('follows the toggle into dark and back', async ({ page }) => {
          await expect(page.locator('body')).toHaveCSS('background-color', pageBackground.light);

          await toggleDark(page);
          await expect(page.locator('body')).toHaveCSS('background-color', pageBackground.dark);
          await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
          expect(await horizontalOverflow(page), 'horizontal overflow in px').toBe(0);

          await page.getByRole('button', { name: 'Switch to light theme' }).click();
          await expect(page.locator('body')).toHaveCSS('background-color', pageBackground.light);
        });
      });
    }
  });
}

test.describe('the collapsible ToC on mobile', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/privacy/');
  });

  test('starts closed so the text is the first thing read', async ({ page }) => {
    await expect(page.locator('.toc-narrow')).not.toHaveAttribute('open', /.*/);
    await expect(page.locator('.toc-narrow .toc-list a').first()).toBeHidden();
    await expect(page.locator('.prose h2').first()).toBeInViewport();
  });

  test('opens and closes from the keyboard', async ({ page }) => {
    const summary = page.locator('.toc-narrow summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.toc-narrow .toc-list a').first()).toBeVisible();

    await page.keyboard.press('Enter');
    await expect(page.locator('.toc-narrow .toc-list a').first()).toBeHidden();
  });

  test('its summary is a 48px target', async ({ page }) => {
    const box = await page.locator('.toc-narrow summary').boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(48);
  });
});

test.describe('the privacy policy', () => {
  test.beforeEach(({ page }) => page.goto('/privacy/'));

  test('has a Website section covering logs, cookies, analytics, the theme preference and the ad', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 2, name: 'Website' })).toBeVisible();
    const website = section(page, 'website');
    const text = await sectionText(website);

    expect(text).toContain('GitHub Pages');
    expect(text).toMatch(/no cookies/i);
    expect(text).toMatch(/no analytics/i);
    expect(text).toMatch(/local storage/i);
    expect(text).toMatch(/never\s+leaves your device/i);
    expect(text).toMatch(/sandboxed frame/i);
    expect(text).toContain('Google Firebase');
    expect(text).toMatch(/IP address/);
    await expect(website.getByRole('link', { name: 'ad-swap.web.app/privacy.html' })).toHaveAttribute(
      'href',
      'https://ad-swap.web.app/privacy.html',
    );
  });

  test('covers subscriptions as well as Lifetime in the Pro purchase section', async ({ page }) => {
    const purchase = section(page, 'pro-purchase');
    const text = await sectionText(purchase);

    expect(text).toMatch(/Lifetime/);
    expect(text).toMatch(/Monthly or Yearly subscription/);
    expect(text).toMatch(/renewals and cancellations/);
    expect(text).toContain('RevenueCat');
    expect(text).toMatch(/oral hygiene data is never sent/);
    expect(text).not.toMatch(/one-time purchase/i);
  });

  test('says how to request deletion of the purchase record, inline in Deleting your data', async ({ page }) => {
    const retention = section(page, 'deleting-your-data');
    const text = await sectionText(retention);

    expect(text).toContain('RevenueCat');
    expect(text).toContain('even after you uninstall');
    expect(text).toContain('order number');
    expect(text).toContain('does not refund the purchase or cancel a subscription');
    expect(text).toContain('Restore purchase');
    await expect(retention.getByRole('link', { name: 'support@gleamit.app' })).toHaveAttribute(
      'href',
      'mailto:support@gleamit.app',
    );
    await expect(retention.getByRole('link', { name: 'Support page' })).toHaveAttribute('href', '/support/');
  });

  test('still says the backup files are not encrypted by Gleamit', async ({ page }) => {
    await expect(page.locator('.prose')).toContainText('The files are not encrypted by Gleamit.');
  });
});

test.describe('the terms', () => {
  test.beforeEach(({ page }) => page.goto('/terms/'));

  test('keeps the medical disclaimer', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 2, name: 'Medical disclaimer' })).toBeVisible();
    await expect(page.locator('.prose')).toContainText('Gleamit is not a medical device and does not give dental advice.');
  });

  test('has a Pro plans section covering Lifetime, auto-renewal, cancellation, refunds and the EULA', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 2, name: 'Pro plans' })).toBeVisible();
    const plans = section(page, 'pro-plans');
    const text = await sectionText(plans);

    expect(text).toMatch(/Lifetime.*paid once/);
    expect(text).toMatch(/Monthly.*Yearly.*renew automatically/s);
    expect(text).toContain('App Store account settings');
    expect(text).toContain('at least 24 hours before the current period ends');
    expect(text).toMatch(/refunds are decided by the store/i);
    await expect(plans.getByRole('link', { name: /standard licence agreement/ })).toHaveAttribute(
      'href',
      'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
    );
  });

  test('makes no not-a-subscription or one-time promise', async ({ page }) => {
    const copy = await page.locator('body').innerText();
    expect(copy).not.toMatch(/not a (recurring )?subscription/i);
    expect(copy).not.toMatch(/one-time purchase/i);
  });

  test('makes clear we are not liable for harm to your teeth', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 2, name: 'Your teeth are your responsibility' })).toBeVisible();
    await expect(page.locator('.prose')).toContainText('not liable for any harm to your teeth, gums or health');
    await expect(page.locator('.prose')).toContainText('Always ask your dentist about your teeth.');
  });
});

test('the text pages sit on the page background, not on a card', async ({ page }) => {
  await page.goto('/privacy/');
  await expect(page.locator('body')).toHaveCSS('background-color', pageBackground.light);
  await expect(page.locator('.prose')).not.toHaveCSS('background-color', cardBackground.light);
});

test('no version number appears in any URL the site emits', async ({ page, request }) => {
  const versioned = /\/v\d+(\/|$)/;

  for (const route of ['/', '/privacy/', '/terms/', '/support/']) {
    await page.goto(route);
    const urls = await page.evaluate(() =>
      [...document.querySelectorAll('[href], [src]')].map((el) => el.getAttribute('href') ?? el.getAttribute('src')!),
    );
    for (const url of urls.filter((url) => !/^[a-z]+:/i.test(url))) {
      expect(url, `${route} emits a versioned URL`).not.toMatch(versioned);
    }
  }

  const sitemap = await (await request.get('/sitemap-0.xml')).text();
  expect(sitemap).not.toMatch(versioned);
});
